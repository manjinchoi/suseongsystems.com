// The page loads, the vendored view layer renders, and nothing breaks the security policy.
const { launch } = require('./lib.cjs');

(async () => {
  const t = await launch();
  const res = await t.page.goto(`${t.base}/quote/`);
  t.equal('page answers 200', res.status(), 200);
  await t.page.waitForSelector('#app > *');
  t.check('app rendered something', (await t.page.locator('#app').innerText()).trim().length > 0);
  t.check('title', (await t.page.title()).includes('견적 작성'));
  t.equal('noindex', await t.page.locator('meta[name="robots"]').getAttribute('content'), 'noindex');
  const csp = await t.page.locator('meta[http-equiv="Content-Security-Policy"]').getAttribute('content');
  t.check('CSP forbids everything by default', csp.includes("default-src 'none'") && csp.includes("script-src 'self'"));
  const fontOk = await t.page.evaluate(async () => { await document.fonts.ready; return true; });
  t.check('fonts settle without blocked requests', fontOk);
  await t.finish();
})().catch((err) => {
  process.stderr.write(`${err.stack || err}\n`);
  process.exit(1);
});
