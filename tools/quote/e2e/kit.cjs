// Browser check of the UI kit: quote/css/app.css (tokens, base, controls) and quote/js/ui/widgets.js.
//   node tools/quote/e2e/kit.cjs
// Opens the harness page kit.html (every widget in every kind and state), checks the looks that the design
// system fixes (font, colours, sizes, focus ring) and the behaviour the screens rely on (commit rules of the
// text fields, Korean input method safety, dialog focus, tab keys, toasts), and saves pictures to
// tools/quote/out/: kit.png and kit-narrow.png (whole page, 1440 and 360 px wide), kit-dialog.png,
// kit-toasts.png and kit-narrow-dialog.png (the window as the user sees it). All data on the page is invented.
const fs = require('node:fs');
const path = require('node:path');
const { launch, ROOT } = require('./lib.cjs');

const TOKENS = {
  '--surface': '#f6f7f9',
  '--surface-raised': '#ffffff',
  '--line': '#d5dbe2',
  '--line-strong': '#7d8b99',
  '--ink': '#16202b',
  '--ink-muted': '#56626f',
  '--brand': '#004099',
  '--on-brand': '#ffffff',
  '--brand-deep': '#002a66',
  '--brand-soft': '#e1e9f5',
  '--accent': '#e8a317',
  '--danger': '#b42318',
  '--danger-soft': '#fde8e6',
  '--warn': '#8a5a00',
  '--warn-soft': '#fdf1d7',
  '--ok': '#1a7f4b',
  '--ok-soft': '#e3f4ea',
};
const BRAND = 'rgb(0, 64, 153)';
const INK = 'rgb(22, 32, 43)';
const LINE_STRONG = 'rgb(125, 139, 153)';
const DANGER = 'rgb(180, 35, 24)';
const WIDGETS = [
  'Button', 'Field', 'TextInput', 'TextArea', 'NumberInput', 'Select', 'Checkbox', 'Tabs', 'Dialog', 'Tag', 'Banner',
  'Toasts', 'Empty', 'Money',
];

function read(rel) {
  return fs.readFileSync(path.join(ROOT, rel), 'utf8');
}

/** Checks that need no browser: what the two source files may and may not contain. */
function staticChecks(t) {
  const css = read('quote/css/app.css');
  const bare = css.replace(/\/\*[\s\S]*?\*\//g, '');
  const urls = [...bare.matchAll(/url\(\s*["']?([^"')]+)["']?\s*\)/g)].map((m) => m[1]);
  const fonts = urls.filter((u) => /\.(woff2?|ttf|otf)$/i.test(u));
  t.check('css: the fonts are the three Pretendard files of this site', fonts.length === 3 && new Set(fonts).size === 3
    && fonts.every((u) => /^\/fonts\/Pretendard-(Regular|SemiBold|Bold)\.subset\.woff2$/.test(u)), fonts.join(' '));
  const elsewhere = urls.filter((u) => /^([a-z][a-z0-9+.-]*:|\/\/)/i.test(u));
  t.check('css: every file it loads is a file of this site', elsewhere.length === 0, elsewhere.join(' '));
  t.check('css: no address of another site', !/https?:|\/\/[a-z]/i.test(bare));
  t.check('css: no @import', !/@import/i.test(bare));
  const preludes = [...bare.matchAll(/(^|[{}])([^{}]+)\{/g)].map((m) => m[2].trim());
  const byId = preludes.filter((p) => !p.startsWith('@') && /#[A-Za-z_]/.test(p));
  t.check('css: nothing is styled through an id', byId.length === 0, byId.join(' | '));
  t.check('css: hairlines, no shadows', !/box-shadow|text-shadow|drop-shadow/.test(bare));
  for (const [name, value] of Object.entries(TOKENS)) {
    t.check(`css: token ${name} is ${value}`, new RegExp(`${name}:\\s*${value}\\s*;`, 'i').test(bare));
  }
  const classes = new Set([...bare.replace(/url\([^)]*\)/g, '').matchAll(/\.([A-Za-z][\w-]*)/g)].map((m) => m[1]));
  const foreign = [...classes].filter((c) => !/^(ui|app|is)-/.test(c));
  t.check('css: class names start with ui- (kit), app- (frame) or is- (state)', foreign.length === 0, foreign.join(' '));

  const js = read('quote/js/ui/widgets.js');
  t.check('widgets: no inline style', !/\bstyle\s*=/.test(js));
  t.check('widgets: no console output, no browser pop-ups', !/console\.|\balert\(|\bconfirm\(|\bprompt\(/.test(js));
  t.check('widgets: imports only the view layer and core/num.js', [...js.matchAll(/from\s+'([^']+)'/g)]
    .every((m) => m[1] === '../vendor/ui.js' || m[1] === '../core/num.js'));
  const indexHtml = read('quote/index.html');
  const kitHtml = read('tools/quote/e2e/kit.html');
  const csp = (text) => (/<meta http-equiv="Content-Security-Policy" content="([^"]+)">/.exec(text) || [])[1];
  t.check('harness page carries the security policy of the app page', Boolean(csp(indexHtml)) && csp(kitHtml) === csp(indexHtml));
}

(async () => {
  const t = await launch({ folderHook: false });
  const { page } = t;
  const same = (name, actual, expected) => t.check(name, JSON.stringify(actual) === JSON.stringify(expected),
    `expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
  const take = () => page.evaluate(() => window.__kit.events.splice(0));
  const named = (events, name) => events.filter((e) => e[0] === name);
  const kitSel = (name) => `[data-kit="${name}"]`;
  const loc = (name) => page.locator(kitSel(name));
  const style = (selector, props) => page.evaluate(([s, list]) => {
    const cs = getComputedStyle(document.querySelector(s));
    return Object.fromEntries(list.map((p) => [p, cs[p]]));
  }, [selector, props]);
  const activeKit = () => page.evaluate(() => (document.activeElement ? document.activeElement.getAttribute('data-kit') : null));
  const selection = (name) => loc(name).evaluate((el) => [el.selectionStart, el.selectionEnd, el.value.length]);
  const settle = () => page.evaluate(() => new Promise((done) => { requestAnimationFrame(() => setTimeout(done, 0)); }));
  /** Picture of the window (t.screenshot() takes the whole page, where a dialog or a toast is not where it shows). */
  const snap = async (name) => {
    fs.mkdirSync(t.outDir, { recursive: true });
    await page.mouse.move(2, 2);
    await settle();
    await page.screenshot({ path: path.join(t.outDir, `${name}.png`) });
  };

  staticChecks(t);

  const res = await page.goto(`${t.base}/tools/quote/e2e/kit.html`);
  t.equal('harness page answers 200', res.status(), 200);
  const rendered = await page.waitForSelector(kitSel('ready'), { timeout: 10000 }).then(() => true, () => false);
  if (!t.check('harness page renders every widget', rendered, 'the page did not render — see the problems below')) {
    await t.finish();
    return;
  }
  const exported = await page.evaluate(async (names) => {
    const mod = await import('/quote/js/ui/widgets.js');
    return names.filter((n) => typeof mod[n] !== 'function');
  }, WIDGETS);
  same('widgets.js exports every widget of the plan', exported, []);

  // ---- design system: font, tokens, base ---------------------------------------------------------------
  const base = await page.evaluate(async (tokenNames) => {
    await document.fonts.ready;
    const loads = await Promise.all(['400', '600', '700'].map((w) => document.fonts.load(`${w} 15px Pretendard`, '견적 Aa 123')
      .then((faces) => faces.length, () => -1)));
    const faces = [...document.fonts].filter((f) => f.family.replace(/["']/g, '') === 'Pretendard');
    const width = (family) => {
      const c = document.createElement('canvas').getContext('2d');
      c.font = `600 40px ${family}`;
      return c.measureText('견적 작성 1,234,567').width;
    };
    const body = getComputedStyle(document.body);
    const root = getComputedStyle(document.documentElement);
    return {
      family: body.fontFamily,
      size: body.fontSize,
      lineHeight: body.lineHeight,
      color: body.color,
      background: body.backgroundColor,
      margin: body.margin,
      wordBreak: body.wordBreak,
      boxSizing: getComputedStyle(document.querySelector('[data-kit="name"]')).boxSizing,
      inputFamily: getComputedStyle(document.querySelector('[data-kit="name"]')).fontFamily,
      buttonFamily: getComputedStyle(document.querySelector('[data-kit="btn-default"]')).fontFamily,
      colorScheme: root.colorScheme,
      check: document.fonts.check('15px Pretendard') && document.fonts.check('600 15px Pretendard')
        && document.fonts.check('700 15px Pretendard'),
      loads,
      faces: faces.map((f) => `${f.weight} ${f.status} ${f.display}`).sort(),
      withFont: width('Pretendard, monospace'),
      withoutFont: width('monospace'),
      tokens: Object.fromEntries(tokenNames.map((n) => [n, root.getPropertyValue(n).trim().toLowerCase()])),
    };
  }, Object.keys(TOKENS));
  t.check('body font family starts with Pretendard', /^"?Pretendard"?\s*,/.test(base.family), base.family);
  same('the three Pretendard weights are declared with font-display: swap and really loaded', base.faces,
    ['400 loaded swap', '600 loaded swap', '700 loaded swap']);
  t.check('document.fonts.check says Pretendard is ready', base.check === true);
  same('each weight resolves to one font file', base.loads, [1, 1, 1]);
  t.check('text is really drawn with Pretendard', Math.abs(base.withFont - base.withoutFont) > 1,
    `${base.withFont} vs ${base.withoutFont}`);
  t.equal('body text is 15 px', base.size, '15px');
  t.equal('body line height is 1.5', base.lineHeight, '22.5px');
  t.equal('body colour is --ink', base.color, INK);
  t.equal('body background is --surface', base.background, 'rgb(246, 247, 249)');
  t.equal('body has no margin', base.margin, '0px');
  t.equal('Korean words are not broken in the middle', base.wordBreak, 'keep-all');
  t.equal('border-box sizing', base.boxSizing, 'border-box');
  t.check('form controls inherit the font', base.inputFamily === base.family && base.buttonFamily === base.family);
  t.equal('light theme only', base.colorScheme, 'light');
  same('design tokens carry the fixed values', base.tokens, TOKENS);

  // ---- focus ring (keyboard) ---------------------------------------------------------------------------
  await page.keyboard.press('Tab');
  t.equal('Tab reaches the first button', await activeKit(), 'btn-default');
  same('keyboard focus shows a 2 px brand outline with 2 px offset',
    await style(`${kitSel('btn-default')}:focus-visible`, ['outlineStyle', 'outlineWidth', 'outlineColor', 'outlineOffset']),
    { outlineStyle: 'solid', outlineWidth: '2px', outlineColor: BRAND, outlineOffset: '2px' });

  // ---- buttons ----------------------------------------------------------------------------------------
  same('primary button: brand fill, white text, 4 px radius, 36 px high',
    await style(kitSel('btn-primary'), ['backgroundColor', 'color', 'borderTopLeftRadius', 'height', 'fontWeight']),
    { backgroundColor: BRAND, color: 'rgb(255, 255, 255)', borderTopLeftRadius: '4px', height: '36px', fontWeight: '600' });
  same('default button: white with a 1 px --line-strong hairline',
    await style(kitSel('btn-default'), ['backgroundColor', 'borderTopWidth', 'borderTopStyle', 'borderTopColor', 'color']),
    { backgroundColor: 'rgb(255, 255, 255)', borderTopWidth: '1px', borderTopStyle: 'solid', borderTopColor: LINE_STRONG, color: INK });
  same('ghost button: no frame, brand text',
    await style(kitSel('btn-ghost'), ['backgroundColor', 'borderTopColor', 'color']),
    { backgroundColor: 'rgba(0, 0, 0, 0)', borderTopColor: 'rgba(0, 0, 0, 0)', color: BRAND });
  same('danger button: danger text and hairline',
    await style(kitSel('btn-danger'), ['borderTopColor', 'color']), { borderTopColor: DANGER, color: DANGER });
  same('small button is 28 px high with 13 px text',
    await style(kitSel('btn-sm-default'), ['height', 'fontSize']), { height: '28px', fontSize: '13px' });
  t.equal('button type defaults to "button"', await loc('btn-default').getAttribute('type'), 'button');
  t.equal('title is passed on', await loc('btn-kbd').getAttribute('title'), '저장 (Ctrl+S)');
  await loc('btn-primary').click();
  await loc('btn-off-primary').click({ force: true });
  same('a button reports its click, a disabled one does not', await take(), [['btn.click', 'primary']]);
  t.check('disabled buttons carry the disabled attribute', await loc('btn-off-danger').isDisabled());
  const looks = ['backgroundColor', 'borderTopColor'];
  const hovered = async (name) => {
    await loc(name).hover({ force: true });
    return [await loc(name).evaluate((el) => el.matches(':hover')), await style(kitSel(name), looks)];
  };
  same('a button under the mouse shows it', await hovered('btn-ghost'),
    [true, { backgroundColor: 'rgb(225, 233, 245)', borderTopColor: 'rgba(0, 0, 0, 0)' }]);
  same('…a disabled one keeps its look',
    [await hovered('btn-off-default'), await hovered('btn-off-primary'), await hovered('btn-off-ghost'), await hovered('btn-off-danger')],
    [
      [true, { backgroundColor: 'rgb(255, 255, 255)', borderTopColor: LINE_STRONG }],
      [true, { backgroundColor: BRAND, borderTopColor: BRAND }],
      [true, { backgroundColor: 'rgba(0, 0, 0, 0)', borderTopColor: 'rgba(0, 0, 0, 0)' }],
      [true, { backgroundColor: 'rgb(255, 255, 255)', borderTopColor: DANGER }],
    ]);
  await page.mouse.move(2, 2);

  // ---- field: label, hint, error ----------------------------------------------------------------------
  t.equal('a field label names its control', await page.getByLabel('수신').getAttribute('data-kit'), 'name');
  const field = await loc('name').evaluate((el) => {
    const box = el.closest('.ui-field');
    const note = document.getElementById(el.getAttribute('aria-describedby'));
    const kids = [...box.children].map((c) => c.className.split(' ')[0]);
    return {
      kids,
      hint: note ? note.textContent : null,
      required: el.getAttribute('aria-required'),
      mark: box.querySelector('.ui-field__req') ? box.querySelector('.ui-field__req').getAttribute('aria-hidden') : null,
      invalid: el.getAttribute('aria-invalid'),
    };
  });
  same('field: label above the control, hint below, required mark kept away from screen readers', field, {
    kids: ['ui-field__label', 'ui-field__control', 'ui-field__hint'],
    hint: '견적서에 그대로 인쇄됩니다',
    required: 'true',
    mark: 'true',
    invalid: null,
  });
  const bad = await loc('project').evaluate((el) => {
    const note = document.getElementById(el.getAttribute('aria-describedby'));
    return {
      invalid: el.getAttribute('aria-invalid'),
      border: getComputedStyle(el).borderTopColor,
      text: note.textContent,
      textColor: getComputedStyle(note).color,
      noteClass: note.className,
    };
  });
  same('field error: text below in the danger colour, control marked invalid', bad, {
    invalid: 'true', border: DANGER, text: '공사명을 적어 주세요', textColor: DANGER, noteClass: 'ui-field__error',
  });
  await page.locator('.ui-field__label', { hasText: '검색' }).click();
  t.equal('clicking a field label puts the cursor in its control', await activeKit(), 'query');
  same('text input: 36 px high, 1 px --line-strong hairline, 4 px radius',
    await style(kitSel('rev'), ['height', 'borderTopWidth', 'borderTopLeftRadius']),
    { height: '36px', borderTopWidth: '1px', borderTopLeftRadius: '4px' });
  t.equal('text input hairline colour', (await style(kitSel('date'), ['borderTopColor'])).borderTopColor, LINE_STRONG);
  same('focused input shows the 2 px brand outline',
    await style(`${kitSel('query')}:focus-visible`, ['outlineStyle', 'outlineWidth', 'outlineColor']),
    { outlineStyle: 'solid', outlineWidth: '2px', outlineColor: BRAND });
  t.check('disabled input is disabled', await loc('rev').isDisabled());
  t.equal('name is passed on', await loc('name').getAttribute('name'), 'customer');
  t.equal('placeholder is passed on', await loc('project').getAttribute('placeholder'), '예: 조립라인 컨베이어 이설 공사');
  t.equal('type is passed on', await loc('date').getAttribute('type'), 'date');
  t.equal('aria-label is passed on', await loc('spec-sm').getAttribute('aria-label'), '사양');
  same('small input is 28 px high', await style(kitSel('spec-sm'), ['height']), { height: '28px' });
  await take();

  // ---- text input: commit rules -----------------------------------------------------------------------
  const name = loc('name');
  await name.fill('샘플모터스(주)');
  same('typing reports onInput and does not commit', await take(), [['name.input', '샘플모터스(주)']]);
  const synthetic = await name.evaluate((el) => {
    const composing = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true, isComposing: true });
    const legacy = new KeyboardEvent('keydown', { key: 'Enter', keyCode: 229, bubbles: true, cancelable: true });
    el.dispatchEvent(composing);
    el.dispatchEvent(legacy);
    return [composing.isComposing, legacy.keyCode];
  });
  same('the synthetic key events look like the ones an input method sends', synthetic, [true, 229]);
  same('Enter while an input method is composing does not commit', await take(), []);
  await page.keyboard.press('Enter');
  same('a normal Enter commits once', await take(), [['name.commit', '샘플모터스(주)']]);
  await page.keyboard.press('Enter');
  await page.keyboard.press('Tab');
  same('Enter again and leaving the field do not commit the same text twice', await take(), []);

  await name.click();
  await page.keyboard.press('End');
  await page.keyboard.type(' 대구공장  ');
  await loc('query').click();
  same('leaving the field commits what was typed', named(await take(), 'name.commit'), [['name.commit', '샘플모터스(주) 대구공장  ']]);
  t.equal('after the commit the field shows the value the caller kept', await name.inputValue(), '샘플모터스(주) 대구공장');

  await name.click();
  await page.keyboard.press('End');
  await page.keyboard.type('x');
  await page.keyboard.press('Backspace');
  await loc('query').click();
  same('text typed and taken back is not a change', named(await take(), 'name.commit'), []);

  await name.fill('가상');
  await page.evaluate(() => window.__kit.rerender());
  await settle();
  t.equal('a redraw of the screen keeps the text being typed', await name.inputValue(), '가상');
  await page.keyboard.press('Escape');
  t.equal('Escape puts the committed text back', await name.inputValue(), '샘플모터스(주) 대구공장');
  await loc('query').click();
  same('…and nothing is committed', named(await take(), 'name.commit'), []);

  await name.fill('가상');
  await page.evaluate(() => window.__kit.setName('가상전자(주)'));
  await settle();
  t.equal('a value changed from outside replaces the text being typed', await name.inputValue(), '가상전자(주)');
  await loc('query').click();
  same('…and the abandoned text is not committed', named(await take(), 'name.commit'), []);

  const pendingBefore = await page.evaluate(() => window.__kit.hasPendingInput());
  await name.fill('테스트산업(주) 2공장');
  const flushed = await page.evaluate(() => [
    window.__kit.hasPendingInput(), window.__kit.commitPendingInput(), window.__kit.hasPendingInput(), window.__kit.commitPendingInput(),
  ]);
  same('hasPendingInput() tells whether the focused field holds uncommitted text; commitPendingInput() commits it at once (for Ctrl+S)',
    [pendingBefore, flushed, named(await take(), 'name.commit')],
    [false, [true, true, false, false], [['name.commit', '테스트산업(주) 2공장']]]);
  t.equal('the field keeps the focus after commitPendingInput()', await activeKit(), 'name');

  // a field whose caller follows every keystroke
  const query = loc('query');
  await query.click();
  await page.keyboard.type('컨베이어');
  t.equal('onInput lets the caller follow every keystroke', await loc('query-echo').innerText(), '컨베이어');
  await page.keyboard.press('Enter');
  same('Enter commits once and reports onEnter', await take(), [['query.commit', '컨베이어'], ['query.enter', '컨베이어']]);
  await page.keyboard.press('Enter');
  same('Enter on unchanged text only reports onEnter', await take(), [['query.enter', '컨베이어']]);
  await page.keyboard.type(' 이설');
  await page.keyboard.press('Escape');
  t.equal('Escape takes the caller back to the committed text', await loc('query-echo').innerText(), '컨베이어');
  t.equal('…and the field shows it', await query.inputValue(), '컨베이어');
  await take();

  // a real input method composition (driven through the browser's own IME channel)
  const cdp = await t.context.newCDPSession(page);
  await name.click();
  await page.keyboard.press('End');
  await cdp.send('Input.imeSetComposition', { text: '한', selectionStart: 1, selectionEnd: 1 });
  await page.evaluate(() => window.__kit.rerender());
  await settle();
  t.equal('a syllable being composed is shown', await name.inputValue(), '테스트산업(주) 2공장한');
  await cdp.send('Input.imeSetComposition', { text: '한글', selectionStart: 2, selectionEnd: 2 });
  await page.evaluate(() => window.__kit.rerender());
  await settle();
  await cdp.send('Input.insertText', { text: '한글' });
  t.equal('a redraw during composition neither doubles nor drops syllables', await name.inputValue(), '테스트산업(주) 2공장한글');
  await page.keyboard.press('Enter');
  same('…and the composed text commits on Enter', named(await take(), 'name.commit'), [['name.commit', '테스트산업(주) 2공장한글']]);

  // text area
  const notes = loc('notes');
  await notes.click();
  await page.keyboard.press('Control+End');
  await page.keyboard.press('Enter');
  await page.keyboard.type('납기는 발주 후 8주입니다.');
  same('Enter in a text area is a line break, not a commit', named(await take(), 'notes.commit'), []);
  await page.keyboard.press('Control+Enter');
  same('Ctrl+Enter commits a text area', named(await take(), 'notes.commit'),
    [['notes.commit', '상기 금액은 부가가치세 별도입니다.\n납기는 발주 후 8주입니다.']]);
  await page.keyboard.type('!');
  await loc('query').click();
  same('leaving a text area commits it', named(await take(), 'notes.commit'),
    [['notes.commit', '상기 금액은 부가가치세 별도입니다.\n납기는 발주 후 8주입니다.!']]);
  t.equal('rows is passed on', await notes.getAttribute('rows'), '3');

  // ---- number input -----------------------------------------------------------------------------------
  const price = loc('price');
  same('number input: a text field with a decimal keypad, right aligned, tabular figures', await price.evaluate((el) => ({
    type: el.type,
    inputmode: el.getAttribute('inputmode'),
    align: getComputedStyle(el).textAlign,
    figures: getComputedStyle(el).fontVariantNumeric,
  })), { type: 'text', inputmode: 'decimal', align: 'right', figures: 'tabular-nums' });
  t.equal('align="left" is honoured', (await style(kitSel('rate'), ['textAlign'])).textAlign, 'left');
  t.equal('align="center" is honoured', (await style(kitSel('profit-sm'), ['textAlign'])).textAlign, 'center');
  await price.click();
  same('clicking a number selects all of it', await selection('price'), [0, 3, 3]);
  await page.keyboard.type('1500');
  await page.keyboard.press('Enter');
  same('Enter commits the typed text as text', await take(), [['price.commit', '1500']]);
  t.equal('the field then shows the value the caller formatted', await price.inputValue(), '1,500');
  same('…selected again, ready for the next number', await selection('price'), [0, 5, 5]);
  await page.keyboard.press('Enter');
  same('Enter without a change commits nothing', await take(), []);
  await page.keyboard.type('99');
  t.equal('typing replaces the selected number', await price.inputValue(), '99');
  await page.keyboard.press('Escape');
  t.equal('Escape restores the shown value', await price.inputValue(), '1,500');
  same('…selected', await selection('price'), [0, 5, 5]);
  await page.keyboard.press('Tab');
  same('…and nothing is committed on the way out', await take(), []);
  await page.keyboard.press('Shift+Tab');
  t.equal('Shift+Tab comes back to the number', await activeKit(), 'price');
  same('reaching a number with the keyboard selects all of it', await selection('price'), [0, 5, 5]);
  await page.keyboard.type('2000');
  await page.keyboard.press('Tab');
  same('leaving the field commits the changed text', await take(), [['price.commit', '2000']]);
  t.equal('…and shows the formatted value', await price.inputValue(), '2,000');
  await price.click();
  await page.keyboard.type('abc');
  await page.keyboard.press('Enter');
  same('text the caller cannot use is still handed over as typed', await take(), [['price.commit', 'abc']]);
  t.equal('…and the field goes back to the value the caller kept', await price.inputValue(), '2,000');
  same('…while the caller shows why', await price.evaluate((el) => ({
    invalid: el.getAttribute('aria-invalid'),
    reason: document.getElementById(el.getAttribute('aria-describedby')).textContent,
  })), { invalid: 'true', reason: '숫자만 넣을 수 있습니다' });
  const composingNumber = await price.evaluate((el) => {
    el.value = '3000';
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true, isComposing: true }));
    el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true, isComposing: true }));
    return el.value;
  });
  same('number input ignores Enter and Escape while composing', [composingNumber, await take()], ['3000', []]);
  await page.keyboard.press('Escape');
  t.equal('…and a real Escape still restores', await price.inputValue(), '2,000');
  t.check('disabled number input is disabled', await loc('qty-off').isDisabled());
  await loc('query').click();
  await take();

  // ---- select and checkbox ----------------------------------------------------------------------------
  await page.selectOption(kitSel('unit'), 'EA');
  same('select reports the chosen value', await take(), [['unit.change', 'EA']]);
  t.equal('…and shows it', await loc('unit').evaluate((el) => el.options[el.selectedIndex].text), 'EA');
  await page.selectOption(kitSel('adjust-unit'), { label: '만원' });
  same('select hands back the value in its own type', await take(), [['adjust.change', ['number', 10000]]]);
  await page.selectOption(kitSel('basis'), { label: '추정' });
  await settle();
  same('a choice the caller does not accept is reported', await take(), [['basis.change', 'estimated']]);
  t.equal('…and the list goes back to the caller\'s value', await loc('basis').evaluate((el) => el.options[el.selectedIndex].text), '확인');
  same('options can be switched off one by one', await loc('basis').evaluate((el) => [...el.options].map((o) => o.disabled)),
    [false, false, true]);
  t.check('disabled select is disabled', await loc('unit-off').isDisabled());
  same('select: 36 px high, hairline, 4 px radius, own arrow instead of the system one',
    await style(kitSel('unit'), ['height', 'borderTopColor', 'borderTopLeftRadius', 'appearance']),
    { height: '36px', borderTopColor: LINE_STRONG, borderTopLeftRadius: '4px', appearance: 'none' });
  t.equal('select takes an aria-label', await loc('unit-sm').getAttribute('aria-label'), '단위');
  same('a field error marks its select too', await loc('payment').evaluate((el) => ({
    invalid: el.getAttribute('aria-invalid'),
    required: el.getAttribute('aria-required'),
    border: getComputedStyle(el).borderTopColor,
    reason: document.getElementById(el.getAttribute('aria-describedby')).textContent,
  })), { invalid: 'true', required: 'true', border: DANGER, reason: '하나를 골라 주세요' });
  t.equal('a field label names its select', await page.getByLabel('조정 단위').getAttribute('data-kit'), 'adjust-unit');

  await page.getByText('직인 넣기').click();
  same('clicking the text of a checkbox switches it', await take(), [['seal.change', false]]);
  t.equal('…and it shows the new state', await loc('seal').isChecked(), false);
  await loc('tail').focus();
  await page.keyboard.press('Space');
  same('Space switches a checkbox', [await take(), await loc('tail').isChecked()], [[['tail.change', true]], true]);
  await loc('stuck').click();
  await settle();
  same('a checkbox the caller does not follow reports the click and stays as it was',
    [await take(), await loc('stuck').isChecked()], [[['stuck.change', true]], false]);
  t.check('disabled checkbox is disabled and checked', await loc('check-off').isDisabled() && await loc('check-off').isChecked());
  t.equal('a checkbox without text takes an aria-label', await loc('check-bare').getAttribute('aria-label'), '1번 줄 선택');
  same('checked box is filled with the brand colour',
    await style(kitSel('tail'), ['backgroundColor', 'borderTopColor', 'width', 'height']),
    { backgroundColor: BRAND, borderTopColor: BRAND, width: '16px', height: '16px' });

  // ---- tabs -------------------------------------------------------------------------------------------
  const tabs = () => page.evaluate(() => [...document.querySelectorAll('.ui-tabs [role="tab"]')].map((el) => ({
    text: el.querySelector('.ui-tab__label').textContent,
    selected: el.getAttribute('aria-selected'),
    tabindex: el.getAttribute('tabindex'),
    focused: el === document.activeElement,
  })));
  const selectedTab = async () => {
    const list = await tabs();
    const on = list.filter((x) => x.selected === 'true');
    return on.length === 1 ? `${on[0].text}${on[0].focused ? ' (focus)' : ''}` : `${on.length} selected`;
  };
  same('tab list: roles, one selected tab, only that one in the Tab order', await page.evaluate(() => {
    const list = document.querySelector('.ui-tabs');
    const all = [...list.querySelectorAll('[role="tab"]')];
    return {
      role: list.getAttribute('role'),
      label: list.getAttribute('aria-label'),
      buttons: all.every((el) => el.tagName === 'BUTTON' && el.type === 'button'),
      selected: all.map((el) => el.getAttribute('aria-selected')).join(' '),
      tabindex: all.map((el) => el.getAttribute('tabindex')).join(' '),
      controls: all[1].getAttribute('aria-controls'),
      panelLabelledBy: document.querySelector('[role="tabpanel"]').getAttribute('aria-labelledby') === all[1].id,
      badges: all[3].querySelectorAll('.ui-count').length,
      plainBadge: all[4].querySelector('.ui-count').textContent,
      off: all[5].disabled,
    };
  }), {
    role: 'tablist',
    label: '견적 편집',
    buttons: true,
    selected: 'false true false false false false',
    tabindex: '-1 0 -1 -1 -1 -1',
    controls: 'kit-tab-items-panel',
    panelLabelledBy: true,
    badges: 2,
    plainBadge: '2',
    off: true,
  });
  await page.getByRole('tab', { name: '원가·마진' }).click();
  same('clicking a tab reports it', await take(), [['tab.change', 'cost']]);
  t.equal('…and selects it', await selectedTab(), '원가·마진 (focus)');
  await page.keyboard.press('ArrowRight');
  t.equal('ArrowRight moves to the next tab', await selectedTab(), '점검 (focus)');
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowRight');
  t.equal('ArrowRight wraps around and skips a disabled tab', await selectedTab(), '기본정보 (focus)');
  await page.keyboard.press('ArrowLeft');
  t.equal('ArrowLeft wraps the other way', await selectedTab(), '미리보기·출력 (focus)');
  await page.keyboard.press('Home');
  t.equal('Home goes to the first tab', await selectedTab(), '기본정보 (focus)');
  await page.keyboard.press('End');
  t.equal('End goes to the last usable tab', await selectedTab(), '미리보기·출력 (focus)');
  same('every move was reported in order', (await take()).map((e) => e[1]), ['checks', 'output', 'header', 'output', 'header', 'output']);
  await page.evaluate(() => document.activeElement.dispatchEvent(
    new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true, cancelable: true, isComposing: true })));
  same('tab keys are ignored while an input method is composing', [await take(), await selectedTab()], [[], '미리보기·출력 (focus)']);
  same('selected tab: brand text over a 2 px brand line',
    await style('.ui-tabs [aria-selected="true"]', ['color', 'borderBottomColor', 'borderBottomWidth', 'fontWeight']),
    { color: BRAND, borderBottomColor: BRAND, borderBottomWidth: '2px', fontWeight: '600' });
  await page.getByRole('tab', { name: '내역' }).click();
  await take();

  // ---- tags, counts, marks, money ---------------------------------------------------------------------
  same('tags: 2 px radius, hairline, kinds by class', await page.evaluate(() => {
    const tags = [...document.querySelectorAll('[data-kit="tags"] .ui-tag')];
    const cs = getComputedStyle(tags[0]);
    return {
      classes: tags.map((el) => el.className),
      radius: cs.borderTopLeftRadius,
      border: `${cs.borderTopWidth} ${cs.borderTopStyle}`,
      height: `${tags[0].getBoundingClientRect().height}px`,
      counts: [...document.querySelectorAll('[data-kit="tags"] .ui-count')].map((el) => el.className),
      marks: [...document.querySelectorAll('[data-kit="tags"] .ui-mark')].map((el) => `${el.className}|${el.getAttribute('role')}|${el.getAttribute('aria-label')}`),
    };
  }), {
    classes: ['ui-tag ui-tag--neutral', 'ui-tag ui-tag--warn', 'ui-tag ui-tag--ok', 'ui-tag ui-tag--brand', 'ui-tag ui-tag--danger',
      'ui-tag ui-tag--neutral ui-tag--dashed'],
    radius: '2px',
    border: '1px solid',
    height: '20px',
    counts: ['ui-count ui-count--neutral', 'ui-count ui-count--brand', 'ui-count ui-count--ok', 'ui-count ui-count--warn', 'ui-count ui-count--danger'],
    marks: ['ui-mark ui-mark--error|img|오류', 'ui-mark ui-mark--warn|img|경고', 'ui-mark ui-mark--ok|img|통과', 'ui-mark ui-mark--info|img|정보'],
  });
  same('money: grouped won, thousand-won with the decimals it needs, a real minus sign, a sign on request, a dash for no value',
    await page.evaluate(() => [...document.querySelectorAll('[data-kit="money"] .ui-num')].map((el) => `${el.tagName}:${el.textContent}`)),
    ['SPAN:17,770,000', 'SPAN:1,234.5', 'SPAN:−547,000', 'SPAN:+453,000', 'SPAN:—', 'SPAN:20,000,000']);
  const figures = await page.evaluate(() => {
    const host = document.querySelector('[data-kit="money"]');
    const width = (cls, text) => {
      const el = document.createElement('span');
      el.className = cls;
      el.textContent = text;
      host.appendChild(el);
      const w = el.getBoundingClientRect().width;
      el.remove();
      return w;
    };
    return {
      variant: getComputedStyle(host.querySelector('.ui-num')).fontVariantNumeric,
      ones: width('ui-num', '1111111111'),
      zeros: width('ui-num', '0000000000'),
    };
  });
  t.check('numbers use tabular figures (every digit as wide as any other)',
    figures.variant === 'tabular-nums' && Math.abs(figures.ones - figures.zeros) < 0.01, JSON.stringify(figures));

  // ---- banners and the empty state --------------------------------------------------------------------
  same('banners: kind by class, status role (alert for danger), action slot', await page.evaluate(() => ['info', 'warn', 'danger'].map((k) => {
    const el = document.querySelector(`[data-kit="banner-${k}"]`);
    return `${el.className}|${el.getAttribute('role')}|${el.querySelectorAll('.ui-banner__action button').length}`;
  })), ['ui-banner ui-banner--info|status|0', 'ui-banner ui-banner--warn|status|1', 'ui-banner ui-banner--danger|alert|0']);
  await page.getByRole('button', { name: '개정 시작' }).click();
  same('the action of a banner is an ordinary button', await take(), [['banner.action']]);
  same('empty state: a title and what to do next', await page.evaluate(() => {
    const el = document.querySelector('.ui-empty');
    return [el.querySelector('.ui-empty__title').textContent, el.querySelectorAll('button').length];
  }), ['견적이 없습니다', 2]);
  same('list row in use: brand-soft with a 2 px brand bar',
    await style('[data-kit="list"] [aria-current="true"]', ['backgroundColor', 'borderLeftColor', 'borderLeftWidth']),
    { backgroundColor: 'rgb(225, 233, 245)', borderLeftColor: BRAND, borderLeftWidth: '2px' });
  same('section header: 2 px ink rule on top',
    await style('.ui-section-head', ['borderTopWidth', 'borderTopStyle', 'borderTopColor']),
    { borderTopWidth: '2px', borderTopStyle: 'solid', borderTopColor: INK });

  // ---- dialog -----------------------------------------------------------------------------------------
  const dialogState = () => page.evaluate(() => {
    const d = document.querySelector('dialog.ui-dialog');
    if (!d) return null;
    return {
      open: d.open,
      modal: d.matches(':modal'),
      title: document.getElementById(d.getAttribute('aria-labelledby')).textContent,
      focus: document.activeElement ? document.activeElement.getAttribute('data-kit') : null,
    };
  });
  await loc('open-dialog').click();
  await page.waitForSelector('dialog.ui-dialog[open]');
  same('a dialog opens as a modal named by its title, with the cursor in its first control', await dialogState(),
    { open: true, modal: true, title: '복사해서 새 견적', focus: 'dialog-name' });
  same('the text of that first control is not touched', await loc('dialog-name').inputValue(), '조립라인 컨베이어 이설 공사');
  t.check('the page behind a modal dialog cannot be used', await page.evaluate(() => {
    const before = document.activeElement;
    const behind = document.querySelector('[data-kit="btn-primary"]');
    behind.focus();
    const reached = document.activeElement === behind;
    before.focus();
    return !reached;
  }));
  await loc('dialog-number').click();
  await page.keyboard.type('7');
  await page.keyboard.press('Escape');
  same('Escape in an edited number restores it and leaves the dialog open',
    [await loc('dialog-number').inputValue(), (await dialogState()).open, await take()], ['19,000,000', true, []]);
  await page.keyboard.press('Escape');
  await page.waitForSelector('dialog.ui-dialog', { state: 'detached' });
  same('Escape calls onClose', await take(), [['dialog.close', 'dismiss']]);
  t.equal('focus returns to the button that opened the dialog', await activeKit(), 'open-dialog');

  await page.keyboard.press('Enter');
  await page.waitForSelector('dialog.ui-dialog[open]');
  const panelBox = await page.locator('.ui-dialog__panel').boundingBox();
  await page.mouse.click(panelBox.x + 12, panelBox.y + panelBox.height - 12);
  await page.mouse.click(panelBox.x + panelBox.width / 2, panelBox.y + 14);
  same('clicks inside the dialog do not close it', [await take(), (await dialogState()).open], [[], true]);
  const nameBox = await loc('dialog-name').boundingBox();
  await page.mouse.move(nameBox.x + nameBox.width - 6, nameBox.y + nameBox.height / 2);
  await page.mouse.down();
  await page.mouse.move(panelBox.x + panelBox.width + 40, nameBox.y + nameBox.height / 2, { steps: 4 });
  await page.mouse.up();
  same('selecting text and letting go outside does not close it', [await take(), (await dialogState()).open], [[], true]);
  await page.mouse.click(8, 8);
  await page.waitForSelector('dialog.ui-dialog', { state: 'detached' });
  same('a click on the backdrop calls onClose', await take(), [['dialog.close', 'dismiss']]);
  t.equal('…and focus returns to the opener again', await activeKit(), 'open-dialog');

  await loc('open-dialog').click();
  await page.waitForSelector('dialog.ui-dialog[open]');
  await page.getByRole('button', { name: '닫기' }).click();
  await page.waitForSelector('dialog.ui-dialog', { state: 'detached' });
  same('the close button calls onClose', await take(), [['dialog.close', 'dismiss']]);

  await loc('open-dialog').click();
  await page.waitForSelector('dialog.ui-dialog[open]');
  await page.keyboard.press('End');
  await page.keyboard.type(' (2차)');
  await loc('dialog-ok').click();
  await page.waitForSelector('dialog.ui-dialog', { state: 'detached' });
  same('a footer button first lets the field commit, then acts',
    await take(), [['project.commit', '조립라인 컨베이어 이설 공사 (2차)'], ['dialog.close', 'ok']]);
  t.equal('…and focus returns to the opener', await activeKit(), 'open-dialog');

  // a dialog opened from a dialog
  await loc('open-dialog').click();
  await page.waitForSelector('dialog.ui-dialog[open]');
  await loc('dialog-ask').click();
  await page.waitForFunction(() => document.querySelectorAll('dialog.ui-dialog[open]').length === 2);
  same('a dialog opened from a dialog goes on top of it and takes the focus and the toasts', await page.evaluate(() => {
    const all = [...document.querySelectorAll('dialog.ui-dialog')];
    return {
      modal: all.map((d) => d.matches(':modal')),
      focus: document.activeElement.getAttribute('data-kit'),
      focusOnTop: all[1].contains(document.activeElement),
      toastsOnTop: document.querySelector('.ui-toasts').parentNode === all[1],
    };
  }), { modal: [true, true], focus: 'ask-no', focusOnTop: true, toastsOnTop: true });
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => document.querySelectorAll('dialog.ui-dialog').length === 1);
  same('Escape closes only the dialog on top', await take(), [['ask.close', 'dismiss']]);
  same('…and the focus and the toasts go back to the dialog below', await page.evaluate(() => {
    const d = document.querySelector('dialog.ui-dialog');
    return [d.open, d.matches(':modal'), document.activeElement.getAttribute('data-kit'), document.querySelector('.ui-toasts').parentNode === d];
  }), [true, true, 'dialog-ask', true]);
  await loc('dialog-cancel').click();
  await page.waitForSelector('dialog.ui-dialog', { state: 'detached' });
  await take();

  await loc('open-wide').click();
  await page.waitForSelector('dialog.ui-dialog[open]');
  const wide = await page.evaluate(() => {
    const d = document.querySelector('dialog.ui-dialog');
    return { cls: d.className, width: d.getBoundingClientRect().width, focus: document.activeElement.getAttribute('aria-label') };
  });
  t.check('wide dialog is wider and, with nothing else to focus, focuses its close button',
    wide.cls === 'ui-dialog ui-dialog--wide' && wide.width > 800 && wide.focus === '닫기', JSON.stringify(wide));
  await page.keyboard.press('Escape');
  await page.waitForSelector('dialog.ui-dialog', { state: 'detached' });
  await take();

  await loc('open-text').click();
  await page.waitForSelector('dialog.ui-dialog[open]');
  t.equal('a dialog with nothing to fill in focuses its first footer button', await activeKit(), 'text-ok');
  await page.keyboard.press('Enter');
  await page.waitForSelector('dialog.ui-dialog', { state: 'detached' });
  same('…so Enter answers it', await take(), [['dialog.close', 'ok']]);

  await loc('open-sticky').click();
  await page.waitForSelector('dialog.ui-dialog[open]');
  t.equal('a dialog without onClose has no close button', await page.locator('.ui-dialog__close').count(), 0);
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await page.mouse.click(8, 8);
  await settle();
  same('…and neither Escape nor the backdrop gets rid of it', [(await dialogState()).open, (await dialogState()).modal, await take()],
    [true, true, []]);
  await loc('sticky-reload').click();
  await page.waitForSelector('dialog.ui-dialog', { state: 'detached' });
  same('…only its own buttons do', await take(), [['dialog.close', 'reload']]);
  t.equal('…and focus returns to the opener', await activeKit(), 'open-sticky');

  // ---- toasts -----------------------------------------------------------------------------------------
  const toasts = () => page.evaluate(() => [...document.querySelectorAll('.ui-toasts .ui-toast')].map((el) => (
    `${el.className}|${el.getAttribute('role')}|${el.querySelector('.ui-toast__text').textContent}`)));
  await loc('toast-ok').click();
  await loc('toast-warn').click();
  await loc('toast-error').click();
  same('toasts stack in order; status role, alert for errors', await toasts(), [
    'ui-toast ui-toast--ok|status|저장했습니다',
    'ui-toast ui-toast--warn|status|옮겨 온 단가 1건을 다시 확인하세요',
    'ui-toast ui-toast--error|alert|엑셀에서 닫고 다시 시도하세요',
  ]);
  same('the stack is fixed to the window, outside the page flow', await page.evaluate(() => {
    const host = document.querySelector('.ui-toasts');
    return [getComputedStyle(host).position, host.parentNode === document.body, document.querySelectorAll('.ui-toasts').length];
  }), ['fixed', true, 1]);
  await page.locator('.ui-toast--warn .ui-toast__close').click();
  same('the close button of a toast calls onDismiss with its id', await take(), [['toast.dismiss', 't2']]);
  t.equal('…and the toast goes away', (await toasts()).length, 2);
  await loc('toast-action').click();
  await page.getByRole('button', { name: '되돌리기', exact: true }).click();
  same('a toast can offer one action; using it also dismisses the toast', await take(), [['toast.action'], ['toast.dismiss', 't4']]);
  await loc('toast-brief').click();
  await page.waitForFunction(() => window.__kit.events.some((e) => e[0] === 'toast.dismiss'), null, { timeout: 5000 });
  same('a toast with a duration dismisses itself', await take(), [['toast.dismiss', 't5']]);
  await page.waitForFunction(() => document.querySelectorAll('.ui-toasts .ui-toast').length === 1, null, { timeout: 10000 });
  same('a finished-work toast dismisses itself after a few seconds', await take(), [['toast.dismiss', 't1']]);
  same('…an error toast stays until it is dismissed', await toasts(), ['ui-toast ui-toast--error|alert|엑셀에서 닫고 다시 시도하세요']);
  await loc('toast-held').click();
  await page.locator('.ui-toast', { hasText: '머무는 알림' }).hover();
  await page.waitForTimeout(2000);
  same('the clock of a toast stops while the mouse is over it', [await take(), (await toasts()).length], [[], 2]);
  await page.mouse.move(2, 2);
  await page.waitForFunction(() => window.__kit.events.some((e) => e[0] === 'toast.dismiss'), null, { timeout: 5000 });
  same('…and runs again when the mouse leaves', await take(), [['toast.dismiss', 't6']]);

  await loc('open-dialog').click();
  await page.waitForSelector('dialog.ui-dialog[open]');
  t.check('toasts move into an open dialog so that they stay on top and usable',
    await page.evaluate(() => document.querySelector('.ui-toasts').parentNode === document.querySelector('dialog.ui-dialog')));
  await loc('dialog-toast').click();
  await page.locator('.ui-toast', { hasText: '같은 이름의 견적이 있습니다' }).waitFor();
  // Checked here, with a dialog and toasts on screen and before the first picture is taken: taking a
  // screenshot leaves an empty style attribute on every input (the tool hides the text cursor that way).
  same('no widget carries a style attribute', await page.evaluate(() => (
    [...document.querySelectorAll('[class*="ui-"][style]')].map((el) => el.className))), []);
  await snap('kit-dialog');
  await page.locator('.ui-toast', { hasText: '같은 이름의 견적이 있습니다' }).locator('.ui-toast__close').click();
  same('a toast over a dialog can be dismissed with the mouse', await take(), [['toast.dismiss', 't7']]);
  t.check('…without closing the dialog', (await dialogState()).open);
  await loc('dialog-cancel').click();
  await page.waitForSelector('dialog.ui-dialog', { state: 'detached' });
  same('when the dialog closes the remaining toasts are back on the page', await page.evaluate(() => [
    document.querySelector('.ui-toasts').parentNode === document.body,
    document.querySelectorAll('.ui-toasts .ui-toast').length,
  ]), [true, 1]);
  await take();

  // ---- no overflow, pictures ----------------------------------------------------------------------------
  const overflow = () => page.evaluate(() => {
    const de = document.documentElement;
    const wide = [];
    document.querySelectorAll('body *').forEach((el) => {
      const r = el.getBoundingClientRect();
      if (r.width > 0 && r.right > de.clientWidth + 0.5 && !el.closest('.ui-table-wrap') && !el.closest('.ui-tabs')) {
        wide.push(`${el.tagName.toLowerCase()}.${el.className} ${Math.round(r.right)}`);
      }
    });
    return { scrollWidth: de.scrollWidth, innerWidth: window.innerWidth, wide: wide.slice(0, 8) };
  });
  const toTop = () => page.evaluate(() => {
    if (document.activeElement) document.activeElement.blur();
    window.scrollTo(0, 0);
  });
  const desktop = await overflow();
  t.check('no horizontal overflow on a desktop window', desktop.scrollWidth <= desktop.innerWidth && desktop.wide.length === 0,
    JSON.stringify(desktop));

  await page.locator('.ui-toast__close').click();
  same('an error toast goes away when it is dismissed', [await take(), (await toasts()).length], [[['toast.dismiss', 't3']], 0]);
  await page.mouse.move(2, 2);
  await toTop();
  await settle();
  const shot = await t.screenshot('kit');
  t.check('screenshot saved', fs.existsSync(shot) && fs.statSync(shot).size > 20000, shot);

  await loc('toast-error').click();
  await loc('toast-warn').click();
  await loc('toast-action').click();
  await loc('toast-ok').click();
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
  await snap('kit-toasts');
  t.equal('four toasts are stacked', (await toasts()).length, 4);

  await page.setViewportSize({ width: 360, height: 780 });
  await settle();
  const phone = await overflow();
  t.check('no horizontal overflow in a 360 px wide window, toasts included',
    phone.scrollWidth <= 360 && phone.innerWidth === 360 && phone.wide.length === 0, JSON.stringify(phone));
  await page.evaluate(() => window.__kit.clearToasts());
  await page.getByRole('tab', { name: '미리보기·출력' }).click();
  t.check('a tab strip wider than the window scrolls inside itself and keeps the chosen tab in view', await page.evaluate(() => {
    const list = document.querySelector('.ui-tabs').getBoundingClientRect();
    const tab = document.querySelector('.ui-tabs [aria-selected="true"]').getBoundingClientRect();
    return tab.left >= list.left - 0.5 && tab.right <= list.right + 0.5 && document.documentElement.scrollWidth <= 360;
  }));
  await loc('open-dialog').click();
  await page.waitForSelector('dialog.ui-dialog[open]');
  const narrowDialog = await page.evaluate(() => {
    const r = document.querySelector('.ui-dialog__panel').getBoundingClientRect();
    return { left: Math.round(r.left), right: Math.round(r.right), bottom: Math.round(r.bottom) };
  });
  t.check('a dialog fits a 360 px wide window with a margin', narrowDialog.left >= 8 && narrowDialog.right <= 352 && narrowDialog.bottom <= 780,
    JSON.stringify(narrowDialog));
  await snap('kit-narrow-dialog');
  await loc('dialog-cancel').click();
  await page.waitForSelector('dialog.ui-dialog', { state: 'detached' });
  await take();
  await toTop();
  await settle();
  await t.screenshot('kit-narrow');

  await t.finish();
})().catch((err) => {
  process.stderr.write(`${err.stack || err}\n`);
  process.exit(1);
});
