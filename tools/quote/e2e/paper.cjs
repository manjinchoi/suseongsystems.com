// Browser check of the paper view: quote/js/ui/paper.js and quote/css/paper.css.
//   node tools/quote/e2e/paper.cjs
// Opens the harness page paper.html (hand-built sample workbooks: a cover-like sheet, a 150-row detail-like sheet
// and a style probe), compares the pages with sheet/paginate.js, measures the looks the view promises (merges,
// lines, alignment, what does not fit, pictures, zoom) and prints to PDF: one A4 PDF page per paper page, also
// when the view sits in a scrolling application frame. Saves tools/quote/out/paper-cover.png,
// paper-detail.png, paper-probe.png and paper.pdf. All names and amounts are invented.
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { pathToFileURL } = require('node:url');
const { launch, ROOT } = require('./lib.cjs');

/** Page objects of a PDF made by Chromium, with their MediaBox. */
function pdfPages(buffer) {
  const text = buffer.toString('latin1');
  const pages = [];
  const re = /\/Type\s*\/Page(?!s)\b/g;
  let m;
  while ((m = re.exec(text))) {
    const start = text.lastIndexOf('<<', m.index);
    const end = text.indexOf('>>', m.index);
    const dict = text.slice(Math.max(0, start - 200), end + 400);
    const box = /\/MediaBox\s*\[\s*([\d.]+)\s+([\d.]+)\s+([\d.]+)\s+([\d.]+)\s*\]/.exec(dict);
    pages.push(box ? { w: Number(box[3]) - Number(box[1]), h: Number(box[4]) - Number(box[2]) } : null);
  }
  return pages;
}

/** The pdftotext command when it is installed (poppler-utils), else null. */
function pdfTextTool() {
  const found = spawnSync('pdftotext', ['-v'], { encoding: 'utf8' });
  return found.error ? null : 'pdftotext';
}

/**
 * The text of every page of a PDF file, in page order (pdftotext ends every page with a form feed). In the order
 * the page draws it (-raw), so that the lines of a wrapped cell stay together.
 */
function pdfPageTexts(file) {
  const out = spawnSync('pdftotext', ['-raw', '-enc', 'UTF-8', file, '-'], { encoding: 'utf8' });
  if (out.status !== 0) throw new Error(`pdftotext failed: ${out.stderr}`);
  return out.stdout.split('\f');
}

(async () => {
  const mod = (rel) => import(pathToFileURL(path.join(ROOT, rel)).href);
  const { paginate } = await mod('quote/js/sheet/paginate.js');
  const helpers = await mod('tools/quote/tests/paper-helpers.js');

  const t = await launch({ folderHook: false });
  const { page, check, equal } = t;
  await page.goto(`${t.base}/tools/quote/e2e/paper.html`);
  await page.waitForFunction(() => window.__paper && document.querySelector('.paper-page'));

  const show = (next) => page.evaluate((n) => window.__paper.show(n), next);
  const domPages = () => page.$$eval('.paper-page', (els) => els.length);

  // ---- page counts: DOM = paginate (in Node) = paperPageCount (in the page)
  const expected = {
    cover: paginate(helpers.coverLikeSheet()).pages.length,
    detail: paginate(helpers.detailLikeSheet(10, 13)).pages.length,
  };
  check('cover-like sheet: one page', expected.cover === 1, `${expected.cover}`);
  check('150-row sheet: three pages or more', expected.detail >= 3, `${expected.detail}`);
  const counts = await page.evaluate(() => window.__paper.counts());
  equal('paperPageCount in the page = paginate in Node', JSON.stringify(Object.values(counts)),
    JSON.stringify([expected.cover, expected.detail]));
  equal('one .paper-page per page', await domPages(), expected.cover + expected.detail);
  equal('paperPageCount of null', JSON.stringify(await page.evaluate(() => window.__paper.countsOf(null))), '{}');
  equal('paperPageCount of text', JSON.stringify(await page.evaluate(() => window.__paper.countsOf('x'))), '{}');

  // ---- what is drawn
  const bodyText = await page.$eval('.paper-root', (el) => el.textContent);
  check('the total 20,000,000 is on the cover', bodyText.includes('20,000,000'));
  const overflow = await page.$$eval('.paper-page', (els) => els.flatMap((pageEl, i) => {
    const p = pageEl.getBoundingClientRect();
    return [...pageEl.querySelectorAll('table, .paper-img')].flatMap((el) => {
      const r = el.getBoundingClientRect();
      const inside = r.left >= p.left - 0.5 && r.top >= p.top - 0.5 && r.right <= p.right + 0.5 && r.bottom <= p.bottom + 0.5;
      return inside ? [] : [`page ${i + 1}: ${el.tagName} ${Math.round(r.left)},${Math.round(r.top)}-${Math.round(r.right)},${Math.round(r.bottom)}`];
    });
  }));
  check('no table or picture runs over its page', overflow.length === 0, overflow.join('; '));
  const tableFit = await page.$$eval('.paper-box', (els) => els.map((box) => {
    const b = box.getBoundingClientRect();
    const t2 = box.querySelector('table').getBoundingClientRect();
    return Math.abs(t2.height - b.height) <= 3 && Math.abs(t2.width - b.width) <= 3;
  }));
  check('every table is as big as paginate computed (within 3 px)', tableFit.every(Boolean), JSON.stringify(tableFit));
  const titleSpan = await page.$eval('.paper-page', (el) => {
    const td = [...el.querySelectorAll('td')].find((cell) => cell.textContent.includes('見'));
    return td ? td.colSpan : null;
  });
  equal('cover title B2:I2 is one cell over 8 columns', titleSpan, 8);
  const img = await page.$eval('.paper-img', (el) => ({ ok: el.complete && el.naturalWidth > 0, src: el.src.slice(0, 5) }));
  check('the picture is drawn from an object URL', img.ok && img.src === 'blob:', JSON.stringify(img));

  // pages 2+ of the detail sheet start with the two title rows
  const repeats = await page.$$eval('.paper-page', (els) => els.slice(2).map((el) => {
    const rows = el.querySelectorAll('tbody tr');
    return rows[0].textContent.replace(/\s+/g, '').includes('내역서') && rows[1].textContent.includes('NO');
  }));
  check('later pages repeat the title rows', repeats.length > 0 && repeats.every(Boolean), JSON.stringify(repeats));

  await t.screenshot('paper-cover');
  await show({ book: 'detail' });
  await t.screenshot('paper-detail');

  // ---- the probe sheet: alignment, lines, fitting
  await show({ book: 'probe', zoom: 1 });
  const probe = await page.evaluate(() => {
    const tds = [...document.querySelectorAll('.paper-page td')];
    const byText = (text) => tds.find((td) => td.textContent === text);
    const css = (el, prop) => (el ? getComputedStyle(el)[prop] : null);
    const cellOf = (text) => byText(text)?.querySelector('.paper-cell');
    const box = (el) => el && el.getBoundingClientRect();
    return {
      left: css(byText('왼쪽'), 'textAlign'),
      number: css(byText('1234.5'), 'textAlign'),
      right: css(byText('오른쪽'), 'textAlign'),
      top: css(byText('위'), 'verticalAlign'),
      bottom: css(byText('아래'), 'verticalAlign'),
      middle: css(byText('가운데'), 'verticalAlign'),
      thin: css(byText('thin'), 'borderTopWidth'),
      medium: css(byText('medium'), 'borderTopWidth'),
      double: [css(byText('double'), 'borderTopStyle'), css(byText('double'), 'borderTopWidth')],
      hair: css(byText('hair'), 'borderTopStyle'),
      big: [css(byText('큰 글자'), 'fontSize'), css(byText('큰 글자'), 'fontWeight'), css(byText('큰 글자'), 'textDecorationLine'),
        css(byText('큰 글자'), 'color'), css(byText('큰 글자'), 'backgroundColor')],
      merged: (() => { const td = byText('병합'); return td ? [td.colSpan, td.rowSpan, css(td, 'borderTopWidth')] : null; })(),
      text: document.querySelector('.paper-page').textContent,
      shrunk: css(byText('줄임 맞춤으로 한 칸에 들어가야 하는 긴 글'), 'fontSize'),
      hashes: tds.some((td) => /^#+$/.test(td.textContent)),
      fits: tds.some((td) => td.textContent === '1,234'),
      acctZero: byText('-') ? css(byText('-'), 'textAlign') : null,
      acctMinus: (() => { const td = tds.find((cell) => cell.querySelector('.paper-acct-sign')); return td ? td.textContent : null; })(),
      date: tds.some((td) => td.textContent === '2026년 12월 3일'),
      twoLines: (() => { const c = cellOf('첫째 줄\n둘째 줄'); return c ? box(c).height > 30 : false; })(),
      spaces: tds.some((td) => td.textContent === '  앞뒤  공백  '),
      markup: tds.some((td) => td.textContent === '<b>&"\'</b>'),
      formulaLike: tds.some((td) => td.textContent === '=1+1'),
      control: tds.some((td) => td.textContent === 'ab c'),
      rowsKeepHeight: (() => {
        const rows = [...document.querySelectorAll('.paper-page tbody tr')];
        return rows.every((tr) => Math.abs(tr.getBoundingClientRect().height - parseFloat(tr.style.height)) <= 1.5);
      })(),
    };
  });
  equal('text left by default', probe.left, 'left');
  equal('numbers right by default', probe.number, 'right');
  equal('alignment from the style', probe.right, 'right');
  equal('vertical top', probe.top, 'top');
  equal('vertical bottom', probe.bottom, 'bottom');
  equal('vertical centre by default', probe.middle, 'middle');
  equal('thin line 1px', probe.thin, '1px');
  equal('medium line 2px', probe.medium, '2px');
  equal('double line 3px double', JSON.stringify(probe.double), JSON.stringify(['double', '3px']));
  equal('hair line dotted', probe.hair, 'dotted');
  equal('font size, bold, underline, colour, fill', JSON.stringify(probe.big),
    JSON.stringify(['26.6667px', '700', 'underline', 'rgb(255, 0, 0)', 'rgb(0, 255, 255)']));
  equal('merged A9:C10 is one cell 3 x 2 with its frame', JSON.stringify(probe.merged), JSON.stringify([3, 2, '2px']));
  check('the hidden row is not drawn', !probe.text.includes(helpers.PROBE.hiddenRow));
  check('the hidden column is not drawn', !probe.text.includes(helpers.PROBE.hiddenCol));
  check('shrink to fit makes the font smaller', parseFloat(probe.shrunk) < (11 * 4) / 3, probe.shrunk);
  check('a number that does not fit shows ####', probe.hashes);
  check('a number that fits is shown', probe.fits);
  check('accounting zero is a dash at the right', probe.acctZero === 'right', probe.acctZero);
  equal('accounting minus sign apart from the number', probe.acctMinus, '-1,500');
  check('date format', probe.date);
  check('a wrapped cell shows its line break', probe.twoLines);
  check('spaces are kept', probe.spaces);
  check('markup is shown as text', probe.markup);
  check('formula-like text is shown as text', probe.formulaLike);
  check('control characters are left out, a tab is a space', probe.control);
  check('no row is taller than its height', probe.rowsKeepHeight);
  await t.screenshot('paper-probe');

  // ---- zoom
  await show({ book: 'both', zoom: 'fit', width: 520 });
  const fitW = await page.$eval('.paper-frame', (el) => el.getBoundingClientRect().width);
  check('zoom fit: the page is as wide as the pane allows', Math.abs(fitW - (520 - 32)) <= 1.5, `${fitW}`);
  await show({ width: null, zoom: 0.5 });
  const halfW = await page.$eval('.paper-frame', (el) => el.getBoundingClientRect().width);
  check('zoom 0.5: half size', Math.abs(halfW - 397) <= 1, `${halfW}`);
  await show({ zoom: 'fit', width: 2000 });
  const fullW = await page.$eval('.paper-frame', (el) => el.getBoundingClientRect().width);
  check('zoom fit never enlarges', Math.abs(fullW - 794) <= 1, `${fullW}`);

  // ---- empty workbooks
  for (const book of ['blank', 'none', 'missing']) {
    await show({ book, width: null });
    const empty = await page.evaluate(() => ({ pages: document.querySelectorAll('.paper-page').length,
      note: Boolean(document.querySelector('.paper-empty')) }));
    check(`${book}: no pages and a short note`, empty.pages === 0 && empty.note, JSON.stringify(empty));
  }

  // ---- object URLs are given back
  await show({ book: 'both' });
  await show({ rebuild: true });
  await show({ mounted: false });
  const urls = await page.evaluate(() => window.__paper.urls);
  check('every object URL is revoked', urls.made.length > 0 && urls.made.every((u) => urls.revoked.includes(u)),
    `${urls.made.length} made, ${urls.revoked.length} revoked`);

  // ---- speed: the 150-row workbook draws quickly
  const took = await show({ book: 'detail', mounted: true, rebuild: true });
  check('the 150-row sheet draws within 1.5 s', took < 1500, `${Math.round(took)} ms`);

  // ---- print to PDF, in a plain page and inside a scrolling application frame
  const textTool = pdfTextTool();
  if (!textTool) process.stdout.write('skip print: every row on its PDF page — pdftotext (poppler-utils) is not installed\n');
  for (const frame of ['plain', 'app']) {
    await show({ book: 'both', frame, zoom: 'fit', width: null });
    await page.evaluate(() => document.documentElement.classList.add('printing'));
    await page.emulateMedia({ media: 'print' });
    const pdf = await page.pdf({ format: 'A4', printBackground: true });
    const pdfFile = path.join(t.outDir, frame === 'plain' ? 'paper.pdf' : 'paper-app.pdf');
    fs.writeFileSync(pdfFile, pdf);
    const pages = pdfPages(pdf);
    equal(`${frame} frame: one PDF page per paper page`, pages.length, await domPages());
    check(`${frame} frame: every PDF page is A4`, pages.every((p) => p && Math.abs(p.w - 595.3) < 3 && Math.abs(p.h - 841.9) < 3),
      JSON.stringify(pages));
    if (textTool) {
      // A page drawn smaller (scale < 1) must still print every row it shows: the browser must not move the rows
      // that would lie below the page at full size to a next page (where the page frame cuts them off).
      const printed = pdfPageTexts(pdfFile);
      const shown = await page.$$eval('.paper-page', (els) => els.map((el) => [...el.querySelectorAll('.paper-cell')]
        .map((cell) => cell.textContent.normalize('NFKC').replace(/\s+/g, '')).filter((text) => text !== '')));
      const missing = [];
      shown.forEach((texts, i) => {
        const pageText = (printed[i] ?? '').normalize('NFKC').replace(/\s+/g, '');
        for (const text of texts) if (!pageText.includes(text)) missing.push(`page ${i + 1}: ${text}`);
      });
      check(`${frame} frame: every cell of every page is on its PDF page`, missing.length === 0,
        `${missing.length} missing, e.g. ${missing.slice(0, 4).join(' | ')}`);
    }
    const printedHead = await page.$eval('[data-test="head"]', (el) => getComputedStyle(el).display);
    equal(`${frame} frame: what is not the paper view is not printed`, printedHead, 'none');
    await page.emulateMedia({ media: 'screen' });
    await page.evaluate(() => document.documentElement.classList.remove('printing'));
  }
  // without the class, printing leaves the page alone
  await page.emulateMedia({ media: 'print' });
  equal('without "printing" the rest of the page stays', await page.$eval('[data-test="head"]', (el) => getComputedStyle(el).display), 'block');
  await page.emulateMedia({ media: 'screen' });

  check('the harness page has the program security policy',
    fs.readFileSync(path.join(ROOT, 'tools/quote/e2e/paper.html'), 'utf8').includes("default-src 'none'"));
  await t.finish();
})().catch((err) => {
  process.stdout.write(`FAIL ${err.stack}\n`);
  process.exit(1);
});
